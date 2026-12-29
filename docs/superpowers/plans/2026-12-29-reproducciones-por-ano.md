# Reproducciones por año (Engine DJ) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En Engine DJ, ver y ordenar las reproducciones de un año concreto, y usar ese periodo en la regla «Reproducciones» de las listas inteligentes.

**Architecture:** `enginePlays.ts` sigue siendo el único sitio que cuenta y reparte; ahora devuelve, por pista, el total y sus escuchas por año. El reparto por año viaja en un campo opcional, `playsByYear`, junto a `playCount`. Los años que se ofrecen son los de la biblioteca entera y llegan por una lectura propia, `playYears`, que sale de las mismas filas del historial ya leídas. La vista deriva la cifra del año elegido, y la regla la evalúa con un reloj inyectado. Un programa sin ese campo se comporta como hoy.

**Tech Stack:** TypeScript, better-sqlite3-multiple-ciphers, React 19, i18next, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-reproducciones-por-ano-design.md`

## Conflictos con el diseño

Resueltos el 29/12 por el coordinador. El plan sigue estas decisiones. Las rutas son relativas a `apps/desktop/src`; `R/` es `renderer/src`.

1. **Qué años se ofrecen.** La Pantalla dice «en la biblioteca»; Datos, «de lo que tiene cargado», que en la vista es solo la playlist abierta (`R/lib/playlistView.ts:211-287`). **Decidido: los años con escuchas en la biblioteca del programa.** Andrea busca lo que no sonó en un año, y una playlist entera a `0×` en 2026 es justo la que quiere ver. Consecuencias:
   - Una sola lectura de los años, `playYears`, para el menú de orden y la ventana de la regla, sin otro recorrido de `hm.db`.
   - Un año recordado se lee como Siempre solo si la biblioteca ya no tiene escuchas en él o el programa no tiene historial con fecha, nunca porque la playlist abierta no tenga.
   - Con un año elegido, toda pista de la playlist enseña su cifra, `0×` incluido, también si todas son cero.
   - En los demás programas no se lee ningún año y el menú es el de hoy.
   - **Límite conocido:** «Reproducciones» se sigue activando con `hasPlays`. En una playlist donde ninguna pista ha sonado nunca, la opción sale atenuada como hoy y no se llega a los años, aunque la biblioteca los tenga.
2. **`Select` no puede dibujar el menú aprobado.** Marca una sola opción (`R/components/Select.tsx:268` y `:306`), el botón enseña y lee el rótulo de esa opción (`:343` y `:378-398`), y `steady` solo reserva el ancho de lo que hay en el menú (`:385-392`). **Aceptado: ampliar la pieza** con `checked` en la opción y `shown` y `room` en el control, los tres opcionales. Su línea entra en `docs/guia-diseno.md` en el mismo commit.
3. **La ventana de la regla no sabe qué años hay.** Solo recibe cifras por programa (`R/components/SmartListModal.tsx:34-49`), y no se piden con reglas incompletas. **Aceptado: los lee aparte**, con la misma `playYears` del punto 1. El periodo se ofrece solo si las listas se sincronizan con Engine DJ, o si la regla ya lo lleva.
4. **El sitio del periodo en la regla no está dibujado.** En la fila actual no cabe: de los 552 px útiles, campo (140), regla, un periodo como «L’année dernière», el botón de quitar y los huecos dejan unos 40 px por valor en un «entre» (estimado, sin medir). **Provisional: una segunda línea dentro de la misma regla.** La Task 5 queda bloqueada hasta que Vicent vea un boceto. Las Tasks 1 a 4 no dependen de ella.

## Global Constraints

- Engine DJ only, nothing changes in rekordbox, Traktor, Serato, VirtualDJ or Apple Music (their sort menu options must compare equal to today's).
- The all-time total must not change because of this work.
- New fields are optional and NO cache namespace or stored format version is bumped (forcing a re-analysis is forbidden).
- A stored smart list rule without a period reads as "always".
- El año es el de la sesión (`Historylist.startTime`), en la hora local del ordenador. Las sesiones con `isDeleted` no cuentan.
- Comments only to explain a WHY. Ninguno que repita el código.
- Selectors: `data-testid` only.
- Tests run from `apps/desktop` with `npx vitest run <file>` (never from the repo root, never the whole suite). Every vitest/tsc/build wrapped in `lockf /tmp/surco-heavy.lock`.
- Los tres proyectos de tsc: `tsconfig.node.json`, `tsconfig.web.json`, `tsconfig.scenarios.json`. Biome on touched files.
- `git add` exact paths, title-only English commit, no prefix, no AI footer, never `--no-verify`.
- New worktree needs `npm ci` (raíz del worktree), then `node -e "require('electron')"` in `apps/desktop` before the first test.
- Tests write only in `mkdtemp` folders and never touch the home directory or a real DJ library.
- No new colours, only tokens. No new shared UI piece (if one turns out to be needed, stop and report).
- Nothing changes size: the sort trigger's reserved width must count the year in the 8 languages.
- Unused code made by the change is removed.
- Texts in 8 languages with informal address. No em dash and no explanatory colon in UI texts.

**Comprobación de cierre de cada tarea** (desde `apps/desktop`, con los ficheros tocados):

```bash
for p in node web scenarios; do lockf /tmp/surco-heavy.lock npx tsc -p tsconfig.$p.json --noEmit || break; done
npx biome check <ficheros tocados>
```

Esperado: exit 0, sin errores ni avisos.

## Review Focus

- Sesión con `startTime` NULL o ilegible entre otras con fecha: cuenta en el total, en ningún año. Si **ninguna** sesión tiene fecha legible, no se sabe nada por año: ni menú ni regla, en vez de «0 este año» en toda la biblioteca. → Task 1
- Playlist donde nada sonó en el año elegido, aunque la biblioteca sí tenga ese año: el año sigue elegido y todas las filas enseñan `0×`. → Tasks 2 y 3
- Año recordado al abrir Surco, antes de saber qué años hay: se mantiene mientras se leen, sin pasar por Siempre y volver. Si la biblioteca ya no lo tiene, entonces se lee como Siempre. → Task 2
- Elegir otro año con una pista seleccionada: la lista se reordena en el acto, aunque hoy retiene el orden mientras no cambia la selección. → Task 3
- «Este año» con Surco abierto al pasar Año Nuevo: la siguiente pasada usa el año nuevo, no el del arranque ni el del guardado. → Task 4

## Dónde se prueba cada fallo del diseño

| Lo que haría de esto un fallo | Test |
|---|---|
| Una cifra de año que no cuadre con Engine | Task 1, `counts a session that crosses New Year whole in the year it began` y `leaves a deleted session out of every year` |
| Que cambie el total de siempre | Task 1, `keeps the total the sum of every year plus the plays with no date`, y todos los tests actuales de `enginePlays.test.ts` con las mismas cifras |
| Que cambie el menú en programas sin fechas | Task 3, `offers exactly today's options where the program has no years`, y Task 2, `asks no other program for its years` |
| Invalidar una caché o un formato | Task 2, `opens a view saved before the years on all time`; Task 4, `reads a rule stored without a period as it always has` |

---

### Task 1: Contar por año

**Files:**
- Modify: `src/main/enginePlays.ts`, `src/main/enginePlaylists.ts` (`metaOf` ~244, `readEngineCollection` ~345), `src/main/enginePlaysFixture.ts`
- Modify: `src/shared/types.ts` (~1320, ~1449)
- Modify, para la lectura de los años: `src/main/engineReads.ts`, `src/main/enginePlaylistsIpc.ts`, `src/main/djIpc.ts`, `src/shared/djApi.ts`, `src/preload/dj.ts`, `src/renderer/src/test/api.ts`
- Test: `src/main/enginePlays.test.ts`, `src/main/engineReads.test.ts`, `src/main/djIpc.test.ts`, `src/preload/dj.test.ts`

(Rutas de todas las tareas relativas a `apps/desktop`.)

**Interfaces:**
- Produces, en `shared/types.ts`: `export type PlaysByYear = Readonly<Record<number, number>>`; campo `playsByYear?: PlaysByYear` en `AppleMusicTrackMeta` y en `CollectionTrack`.
- Produces, en `enginePlays.ts`: `interface TrackPlays { total: number; byYear?: PlaysByYear }`; `interface EnginePlays { dated: boolean; of: ReadonlyMap<string, TrackPlays> }`, donde `dated` es falso cuando hay sesiones pero ninguna con fecha legible; `readEnginePlays(libraryDir: string, library: EngineDb): EnginePlays | null`; `engineSessionYear(startTime: unknown): number | null`.
- Produces, en `enginePlays.ts`: `enginePlayYears(libraryDir: string, library: EngineDb): number[]`, los años con escuchas de alguna pista de la biblioteca ya hecho el reparto, del más reciente al más antiguo. `[]` si `dated` es falso, si no hay historial o si no se puede leer. Un año que solo tiene escuchas de pistas borradas sin heredera no sale: sería cero en toda la biblioteca.
- Produces, la lectura única de los años: `playYears` en `READS`; `DjReadMain.playYears?(): Awaitable<number[]>`, opcional como `matching` y presente solo en Engine; canal `dj:playYears`; `DjApi.playYears(p: DjProgram): Promise<number[]>`.
- En la fila de la playlist, `playsByYear` va solo si tiene algún año. En la colección va siempre que `dated` sea verdad, `{}` si la pista no sonó, porque «0 ese año» y «no se sabe» son respuestas distintas para una regla.

- [ ] **Step 1: Ampliar el fixture**

`sessions` admite `startTime?: number | string`. Sin él se escribe NULL, como hoy.

- [ ] **Step 2: Escribir los tests que fallan**

`describe('the plays of each year')` en `enginePlays.test.ts`, con `LIBRARY` y `TRACKS`. `at(y, m, d, h, min)` = `new Date(y, m, d, h, min).getTime() / 1000`. Cada caso lee playlist y colección.

```ts
// 'tells the plays of each year apart, and the total stays their sum'
// sesión 1 = at(2025, 5, 1, 22, 0), pista 91 suena 2; sesión 2 = at(2026, 5, 1, 22, 0), suena 3
expect(meta.playCount).toBe(5)
expect(meta.playsByYear).toEqual({ 2025: 2, 2026: 3 })
// 'counts a session that crosses New Year whole in the year it began'
// sesión at(2025, 11, 31, 23, 0), 40 entradas (la fixture ya les pone otra fecha propia)
expect(meta.playsByYear).toEqual({ 2025: 40 })
// 'leaves a deleted session out of every year'
// 2026 con isDeleted: 1, 2025 viva
expect(meta.playsByYear).toEqual({ 2025: 1 })
// 'keeps the total the sum of every year plus the plays with no date'
// una sesión 2026 (1), otra sin startTime (1), otra con startTime 'soon' (1)
expect(meta.playCount).toBe(3)
expect(meta.playsByYear).toEqual({ 2026: 1 })
// 'knows no year when no session has a date, rather than say nothing sounded'
// una sola sesión sin fecha
expect(meta.playCount).toBe(1)
expect(meta).not.toHaveProperty('playsByYear')
expect(collection.every((t) => !('playsByYear' in t))).toBe(true)
// 'says a track never played has no plays in any year'
// historial con fecha; pista C, y también una biblioteca sin hm.db
expect(collectionTrack.playsByYear).toEqual({})
```

En el `describe` de las versiones borradas:

```ts
// 'hands a removed version down in the year it sounded'
// GONE suena 3 en 2023, KEPT 1 en 2026
expect(meta.playCount).toBe(4)
expect(meta.playsByYear).toEqual({ 2023: 3, 2026: 1 })
// 'still counts the total of a history whose sessions keep no start time'
// ALTER TABLE Historylist DROP COLUMN startTime
expect(meta.playCount).toBe(4)
expect(meta).not.toHaveProperty('playsByYear')
```

Y uno directo:

```ts
// 'reads the year on the DJ's own clock and refuses what is not a date in seconds'
expect(engineSessionYear(at(2026, 11, 31, 23, 30))).toBe(2026)
expect(engineSessionYear(at(2027, 0, 1, 0, 30))).toBe(2027)
for (const bad of [null, '', 'soon', 0, -1, Number.NaN, 1_790_000_000_000])
  expect(engineSessionYear(bad)).toBeNull()
```

El último valor son milisegundos: daría un año de cinco cifras, y un año así no es una fecha.

Los años de la biblioteca:

```ts
// enginePlays.test.ts, con runEngineRead(dir, 'playYears', undefined)
// 'lists the years of the whole library, the latest first, whatever playlist the tracks are in'
// la pista 3, fuera de la playlist, sonó en 2024; la 1, en 2026 y 2023
expect(years(dir)).toEqual([2026, 2024, 2023])
// 'lists no year without a history, with a damaged one or with one that has no dates'
expect(years(dir)).toEqual([])
// 'lists a year handed down by a removed version, and not one nobody inherits'
// GONE en 2023 con una heredera: [2023]; con dos candidatas (WITH_DUB): []
// djIpc.test.ts, como el de matching (~80)
expect(await handler('dj:playYears')({}, 'engine')).toEqual([2026])
await expect(handler('dj:playYears')({}, 'traktor')).rejects.toThrow('traktor has no playYears')
// dj.test.ts, una fila más en la tabla (~96)
['playYears', 'dj:playYears', []]
```

- [ ] **Step 3: Verlos fallar**

Run: `lockf /tmp/surco-heavy.lock npx vitest run src/main/enginePlays.test.ts src/main/djIpc.test.ts src/preload/dj.test.ts`
Expected: FAIL en los nuevos (`engineSessionYear` no existe, `playsByYear` ausente). Los existentes pasan.

- [ ] **Step 4: Implementar**

- Una sola consulta y un solo recorrido: la de `historyRows` pasa a agrupar por `t.id, l.id` y devuelve además `l.startTime`. En JS se pliega a una fila por pista del historial (`HistoryRow` con `n` y sus años), con el año de cada sesión calculado una vez. Lo que queda en `held` sigue siendo una fila por pista.
- `handOver` conserva sus mapas por origen y por canción, sin recorridos por pista, y suma total y años en la misma pasada.
- Las columnas que pueden faltar (`title`, `artist`, `startTime`) se miran con `PRAGMA table_info` en vez de reintentar por mensaje de error, porque ahora pueden faltar por separado. Quita el reintento.
- Sin `hm.db`, `dated` es verdad y `of` está vacío: nada ha sonado. Ilegible sigue siendo `null`.
- `enginePlayYears` sale de `readEnginePlays`, así que usa las filas de `held` y no vuelve a recorrer `hm.db`. En `READS` abre la biblioteca con `long`, como la colección, porque el reparto la recorre entera.
- El comentario de cabecera explica por qué el año es el de la sesión y no el de la escucha.

- [ ] **Step 5: Adaptar los tests que leen la forma antigua**

En `keeps nothing handed over from a copy of the library older than m.db`, `readEnginePlays(...)?.get(kept)` pasa a `?.of.get(kept)`, con la misma expectativa. La comparación exacta de `engineReads.test.ts:98-116` gana `playsByYear: {}` en las dos pistas. Ninguna aserción sobre `playCount` cambia. Dilo en el informe.

- [ ] **Step 6: Verlos pasar y mutar**

Run: `lockf /tmp/surco-heavy.lock npx vitest run src/main/enginePlays.test.ts src/main/engineReads.test.ts src/main/enginePlaylists.test.ts src/main/enginePlaylistsIpc.test.ts src/main/smartListSync.test.ts src/main/djIpc.test.ts src/preload/dj.test.ts`
Expected: PASS, ninguno saltado.

Mutaciones: `getFullYear` por `getUTCFullYear` (cae el test directo; en una máquina en UTC no caería, comprueba que esta está en hora de España) y el año de la entrada en vez del de la sesión (cae el de Nochevieja). Restaura.

- [ ] **Step 7: Cierre y commit**

```bash
git add apps/desktop/src/main/{enginePlays,enginePlaysFixture,enginePlaylists,engineReads,enginePlaylistsIpc,djIpc}.ts apps/desktop/src/main/{enginePlays,engineReads,djIpc}.test.ts apps/desktop/src/shared/{types,djApi}.ts apps/desktop/src/preload/{dj,dj.test}.ts apps/desktop/src/renderer/src/test/api.ts
git commit -m "Count the plays of an Engine DJ track by year"
```

---

### Task 2: La vista de un año

**Files:**
- Create: `src/shared/datedPlays.ts`, `src/renderer/src/lib/playsYear.ts`, `src/renderer/src/hooks/usePlayYears.ts`
- Modify: `src/renderer/src/lib/playlistView.ts`, `src/renderer/src/lib/appStore.ts`, `src/renderer/src/lib/sessionView.ts`, `src/renderer/src/App.tsx` (solo la llamada a `listScopeFlags`, ~3535)
- Test: `src/renderer/src/lib/playsYear.test.ts` y `src/renderer/src/hooks/usePlayYears.test.tsx` (nuevos), `playlistView.test.ts`, `sessionView.test.ts`, `triage.test.ts`

**Interfaces:**
- Consumes: `PlaysByYear`, `meta.playsByYear` y `window.api.dj.playYears` (Task 1).
- Produces, en `shared/datedPlays.ts`: `DATED_PLAYS_PROGRAM: DjProgram = 'engine'`, el único cuyo historial tiene fecha.
- Produces: `usePlayYears(enabled: boolean): readonly number[] | undefined`. `[]` si no está activa o si la lectura falla; `undefined` solo mientras llega la primera respuesta.
- Produces, en `playsYear.ts`: `playsInYear(tracks: readonly TrackItem[], byYearOf: ReadonlyMap<string, PlaysByYear>, year: number): ReadonlyMap<string, number>`, con 0 para toda pista sin escuchas.
- Produces, en `PlaylistScope`: `playsByYearOf: ReadonlyMap<string, PlaysByYear>`. La vista no deriva años.
- Produces: `ListScopeContext` gana `pickedPlaysYear: number | null` y `playYears: readonly number[] | undefined`, los de la biblioteca. `ListScope` gana `playsYear: number | null`, el año que de verdad rige: no nulo solo si `sortBy` es `'plays'` y el año está en `playYears`, o `playYears` aún no ha llegado.
- Produces: `AppState.playsYear: number | null` (inicial `null`) y `SessionView.playsYear?: number`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// usePlayYears.test.tsx
// 'asks Engine DJ for the years of its library, once'
expect(result.current).toBeUndefined()
await waitFor(() => expect(result.current).toEqual([2026, 2023]))
expect(api.dj.playYears).toHaveBeenCalledExactlyOnceWith('engine')
// 'asks no other program for its years'   enabled false
expect(result.current).toEqual([])
expect(api.dj.playYears).not.toHaveBeenCalled()
// 'has no years when they cannot be read'
await waitFor(() => expect(result.current).toEqual([]))
// playsYear.test.ts
// 'gives a track with no plays that year a zero, the never played too, since those are the ones looked for'
// a = { 2026: 3 }, b = { 2025: 9 }, c sin entrada
expect(playsInYear([a, b, c], byYearOf, 2026)).toEqual(new Map([['a', 3], ['b', 0], ['c', 0]]))

// playlistView.test.ts
// 'gathers the plays by year of each track'
expect(view.playsByYearOf).toEqual(new Map([['a', { 2025: 2, 2026: 3 }]]))
// 'follows a new night without laying the playlist out again' (como el de playsOf, ~158)
expect(after.playsByYearOf).toEqual(new Map([['a', { 2025: 2, 2026: 3, 2027: 1 }]]))
expect(after.ids).toBe(before.ids)
// listScopeFlags: 'holds the year only while the order is the plays'   playYears [2026, 2023]
expect(flags({ pickedSort: 'plays', pickedPlaysYear: 2026 }).playsYear).toBe(2026)
expect(flags({ pickedSort: 'bpm', pickedPlaysYear: 2026 }).playsYear).toBeNull()
// 'keeps the year in a playlist where nothing sounded that year, which is the one to look for'
// playlist con playsOf { a: 4 } y playsByYearOf { a: { 2023: 4 } }, playYears [2026, 2023]
expect(flags({ pickedSort: 'plays', pickedPlaysYear: 2026 }).playsYear).toBe(2026)
// 'reads a remembered year as all time once the library has no plays in it'   playYears [2023], y también []
expect(flags({ pickedSort: 'plays', pickedPlaysYear: 2026 })).toMatchObject({ sortBy: 'plays', playsYear: null })
// 'holds a remembered year while the years of the library are read'   playYears undefined
expect(flags({ pickedSort: 'plays', pickedPlaysYear: 2026 }).playsYear).toBe(2026)

// triage.test.ts
// 'sorts the tracks with no plays in the year as zero, first or last with the direction'
// playsOf = { x: 0, most: 14, few: 1 }
expect(order('asc')).toEqual(['most', 'few', 'x'])
expect(order('desc')).toEqual(['x', 'few', 'most'])

// sessionView.test.ts
// 'brings the year back with the order'
expect(parseSessionView(written)?.playsYear).toBe(2026)
expect(viewPatch(view).playsYear).toBe(2026)
// 'opens a view saved before the years on all time'
expect(viewPatch(parseSessionView({ sortBy: 'plays' })!).playsYear).toBeNull()
// 'lets go of a year that is not one'
for (const playsYear of ['2026', 20.5, null]) expect(parseSessionView({ playsYear })).not.toHaveProperty('playsYear')
```

El de `triage` debería pasar ya: fija que un 0 explícito ordena como valor. El caso sin cifra de `:985` no se toca.

- [ ] **Step 2: Verlos fallar**

Run: `lockf /tmp/surco-heavy.lock npx vitest run src/renderer/src/hooks/usePlayYears.test.tsx src/renderer/src/lib/playsYear.test.ts src/renderer/src/lib/playlistView.test.ts src/renderer/src/lib/sessionView.test.ts src/renderer/src/lib/triage.test.ts`
Expected: FAIL en los nuevos, salvo el de `triage`.

- [ ] **Step 3: Implementar**

- `usePlayYears` sigue a `useRekordboxMatching`, con la clave `['source-tree', DATED_PLAYS_PROGRAM, 'playYears']`: así se relee con el árbol, al volver el foco, y conserva los años de antes mientras tanto.
- `playsByYearOf` va también en la rama de `playlistView` que reutiliza `previous` (~273), como `playsOf`.
- `sessionViewOf` solo escribe `playsYear` cuando hay uno, así una sesión sin año se guarda igual que hoy. Elegir otro orden no lo borra del store.
- `App.tsx` pasa ya a `listScopeFlags` el `playsYear` del store y `usePlayYears(sourceProgram === DATED_PLAYS_PROGRAM)`, o esta tarea no compila. Nada se ve aún: el menú y las cifras llegan en la Task 3.

- [ ] **Step 4: Verlos pasar, junto a los vecinos**

Run: el del Step 2 más `src/renderer/src/hooks/useSessionPersistence.test.tsx`
Expected: PASS. Mutación: quita el campo de la rama `previous` y cae `follows a new night…`.

- [ ] **Step 5: Cierre y commit**

```bash
git add apps/desktop/src/shared/datedPlays.ts apps/desktop/src/renderer/src/hooks/usePlayYears.ts apps/desktop/src/renderer/src/hooks/usePlayYears.test.tsx apps/desktop/src/renderer/src/lib/playsYear.ts apps/desktop/src/renderer/src/lib/playsYear.test.ts apps/desktop/src/renderer/src/lib/playlistView.ts apps/desktop/src/renderer/src/lib/playlistView.test.ts apps/desktop/src/renderer/src/lib/appStore.ts apps/desktop/src/renderer/src/lib/sessionView.ts apps/desktop/src/renderer/src/lib/sessionView.test.ts apps/desktop/src/renderer/src/lib/triage.test.ts apps/desktop/src/renderer/src/App.tsx
git commit -m "Let the list view read the plays of one year"
```

---

### Task 3: El menú de orden

**Files:**
- Modify: `src/renderer/src/components/Select.tsx`, `src/renderer/src/components/TrackListHeader.tsx` (~116, ~479, ~690-745), `src/renderer/src/App.tsx` (~1026-1050, ~3520, ~4012-4090, ~8964, ~9095)
- Modify: `src/renderer/src/i18n/locales/{ca,de,en,es,fr,it,ja,pt-BR}.json`, `docs/guia-diseno.md`
- Test: `Select.test.tsx`, `TrackListHeader.test.tsx`, `TrackList.test.tsx`, `App.test.tsx`

**Interfaces:**
- Consumes: `usePlayYears`, `DATED_PLAYS_PROGRAM`, `playsInYear`, `PlaylistScope.playsByYearOf`, `ListScope.playsYear`, `AppState.playsYear` (Task 2).
- Produces, en `Select`: `SelectOption.checked?: boolean` (manda sobre `value` en la marca y en `aria-selected`); `Props.shown?: string` (texto del botón y de su nombre accesible, en lugar del rótulo elegido); `Props.room?: string` (texto que `steady` cuenta además de las opciones).
- Produces, en `TrackListHeader`: `playYears?: readonly number[]`, `playsYear?: number | null`, `setPlaysYear?: (year: number | null) => void`, `datedPlays?: boolean`.
- Valores de las opciones: `plays:always` y `plays:2026`. Testids: `track-sort-option-plays:always`, `track-sort-option-plays:2026`.

**Textos:**

| Clave | ca | de | en | es | fr | it | ja | pt-BR |
|---|---|---|---|---|---|---|---|---|
| `sidebar.sort.always` | Sempre | Gesamt | All time | Siempre | Depuis toujours | Sempre | 全期間 | Sempre |
| `sidebar.sort.playsYear` | Reproduccions {{year}} | Wiedergaben {{year}} | Plays {{year}} | Reproducciones {{year}} | Lectures {{year}} | Riproduzioni {{year}} | 再生回数 {{year}}年 | Reproduções {{year}} |

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// Select.test.tsx
// 'marks a second option the caller checks, for a menu that narrows what was chosen'
expect(option('plays')).toHaveAttribute('aria-selected', 'true')
expect(option('2026')).toHaveAttribute('aria-selected', 'true')
// 'says on the trigger, and out loud, what the caller shows instead of the option'
expect(trigger).toHaveTextContent(/^Plays 2026$/)
expect(trigger).toHaveAccessibleName('Sort: Plays 2026')
// 'keeps room for a text no option holds'
expect(sizersOf(trigger)).toEqual(['Default', 'Name', 'Artist', 'Plays 2000'])

// TrackListHeader.test.tsx
// 'offers all time and each year under the plays, the latest first'  (sortBy 'plays', playYears [2026, 2025], playsYear 2026)
expect(optionIds().slice(-4)).toEqual(['plays', 'plays:always', 'plays:2026', 'plays:2025'])
expect(checkedIds()).toEqual(['plays', 'plays:2026'])
expect(screen.getAllByTestId('track-sort-separator')).toHaveLength(1)
expect(screen.getByTestId('track-sort-label')).toHaveTextContent('Plays 2026')
// 'picks a year without touching the order, and all time gives it up'
expect(setPlaysYear).toHaveBeenNthCalledWith(1, 2025)
expect(setPlaysYear).toHaveBeenNthCalledWith(2, null)
expect(setSortBy).not.toHaveBeenCalled()
// 'offers no year under another order'  (sortBy 'bpm', playYears [2026])
expect(optionIds()).toEqual(TODAY)
// 'offers exactly today's options where the program has no years'  (sortBy 'plays', playYears [])
expect(optionIds()).toEqual(TODAY)
expect(sizers()).toEqual(TODAY_LABELS)
// it.each de los 8 idiomas: 'keeps room for the year before one is picked in %s'  (datedPlays, playsYear null)
expect(sizers()).toContain(i18n.t('sidebar.sort.playsYear', { year: 2000 }))

// TrackList.test.tsx
// 'draws a zero for a track that did not sound that year'  (playsOf = { a: 3, b: 0 })
expect(slotB).toHaveTextContent(/^0×$/)
expect(cell(rowB, 'plays')).toHaveTextContent(/^0$/)

// App.test.tsx, playYears de Engine [2026, 2025, 2019], playlist: a.wav { 2025: 3 }, b.wav { 2025: 1, 2026: 40 }, a.wav seleccionada
// 'shows and sorts by the plays of the year picked, and the total comes back with another order'
expect(slots()).toEqual(['41×', '3×'])        // Reproducciones, Siempre
expect(slots()).toEqual(['40×', '0×'])        // 2026
expect(slots()).toEqual(['0×', '40×'])        // 2026, sentido invertido
expect(slots()).toEqual(['3×', '1×'])         // sentido de vuelta y 2025, con a.wav aún seleccionada
// al elegir BPM y volver a Reproducciones: 2025 sigue marcado y las cifras son ['3×', '1×']
// 'offers a year nothing in the open playlist sounded in, with every track at zero'
expect(slots()).toEqual(['0×', '0×'])         // 2019
expect(screen.getByTestId('track-sort')).toHaveTextContent('Plays 2019')
// 'reads no years for a program whose plays have no date'  (la misma playlist en rekordbox, solo con playCount)
expect(api.dj.playYears).not.toHaveBeenCalled()
expect(optionIds()).toEqual([...TODAY, 'renumber'])   // «Guardar este orden» sale como hoy
// en el primero, con el orden en BPM, la columna «Reprod.» del Reproductor enseña ['41', '3'] sin importar el orden de filas
```

`TODAY` es la lista de `TrackListHeader.test.tsx:879-896`, escrita literal en el test. `TODAY_LABELS`, los rótulos de esas opciones.

- [ ] **Step 2: Verlos fallar**

Run: `lockf /tmp/surco-heavy.lock npx vitest run src/renderer/src/components/Select.test.tsx src/renderer/src/components/TrackListHeader.test.tsx src/renderer/src/components/TrackList.test.tsx`
y `lockf /tmp/surco-heavy.lock npx vitest run src/renderer/src/App.test.tsx -t "year"`
Expected: FAIL. El de `TrackList` puede pasar ya, porque el dibujo solo mira `undefined`: déjalo, fija la regla del cero.

- [ ] **Step 3: Implementar `Select` y la cabecera**

- El grupo va justo detrás de «Reproducciones», con `divided` en «Siempre», y «Guardar este orden» sigue detrás con su propia línea. Sin icono, como el boceto.
- `room` es `tr('sidebar.sort.playsYear', { year: 2000 })` cuando `datedPlays`, y el rótulo lleva `tabular-nums` para que cualquier año mida lo mismo. Se reserva por programa y no por playlist: así la barra no se mueve al pasar de una playlist de Engine a otra ni mientras se lee, y en los demás programas no se reserva nada.
- `docs/guia-diseno.md`, tabla de piezas: una fila para `Select` con lo que admite ahora (menú que acota la opción elegida, con `checked`, `shown` y `room`).

- [ ] **Step 4: Conectar `App.tsx`**

- `datedPlays` es `sourceProgram === DATED_PLAYS_PROGRAM`, la misma condición que ya activa `usePlayYears` (Task 2). La cabecera recibe `playYears ?? []`.
- Una sola lista de cifras memorizada, `shownPlays`: `playlistScope?.playsOf` con Siempre, `playsInYear(...)` con un año. La reciben `sortTracks` y `TrackList`. `hasPlays` sigue saliendo del total, con el límite conocido del Conflicto 1.
- `setPlaysYear` hace lo mismo que `setSortBy` (suelta `sortSetByDecks` y `awaitingFitScores`, sube `sortPicks`) y no toca `sortBy` ni `sortDir`.
- El año entra en `viewKey` y en lo que `heldOrder` recuerda como orden, o la lista retendría el orden viejo con una pista seleccionada. La comparación con `sortSetByDecks` sigue siendo `sortBy|sortDir`, sin año.

- [ ] **Step 5: Verlos pasar**

Run: los del Step 2, más `lockf /tmp/surco-heavy.lock npx vitest run src/renderer/src/i18n` y `lockf /tmp/surco-heavy.lock npx vitest run src/renderer/src/App.test.tsx -t "sort"`
Expected: PASS. Mutación: quita el año de `viewKey` y cae el de `App` en el paso a 2025.

- [ ] **Step 6: Mirarlo en la app compilada**

Con el skill `apps/desktop:run-desktop`, un perfil temporal y una biblioteca de Engine sintética en `mkdtemp` hecha con las fixtures (años 2023 a 2026). Antes de arrancar, en su `settings.json`: `rekordboxDbPath` a una ruta inexistente y `hiddenSources` con `appleMusic`. La app nunca se activa ni toma el foco.

Recortes a 3× del menú abierto y del botón, en oscuro y claro, en alemán e italiano, en Lista y en el Reproductor, y con la ventana en su tamaño mínimo. Mide la `x` de `track-sort-direction` con Siempre, con 2026, con 2023 y con otro orden: tiene que ser idéntica. Si algo se mueve o se corta, arréglalo antes del commit.

- [ ] **Step 7: Cierre y commit**

```bash
git add apps/desktop/src/renderer/src/components/Select.tsx apps/desktop/src/renderer/src/components/Select.test.tsx apps/desktop/src/renderer/src/components/TrackListHeader.tsx apps/desktop/src/renderer/src/components/TrackListHeader.test.tsx apps/desktop/src/renderer/src/components/TrackList.test.tsx apps/desktop/src/renderer/src/App.tsx apps/desktop/src/renderer/src/App.test.tsx apps/desktop/src/renderer/src/i18n/locales/{ca,de,en,es,fr,it,ja,pt-BR}.json docs/guia-diseno.md
git commit -m "Sort an Engine DJ playlist by the plays of one year"
```

---

### Task 4: El periodo en la regla

**Files:**
- Modify: `src/shared/smartList.ts`, `src/main/smartListPlan.ts`, `src/main/smartListSync.ts`, `src/main/smartListIpc.ts`, `src/main/index.ts` (~2573)
- Test: `src/shared/smartList.test.ts`, `src/main/smartListPlan.test.ts`, `src/main/smartListSync.test.ts`, `src/main/smartListIpc.test.ts`, `src/main/smartListStore.test.ts`; `src/main/smartListSync.integration.test.ts` solo gana `now`

**Interfaces:**
- Consumes: `CollectionTrack.playsByYear` y `PlaysByYear` (Task 1).
- Produces, en `shared/smartList.ts`: `type SmartPeriod = 'thisYear' | 'lastYear' | number`; `SmartRule.period?: SmartPeriod`; `isSmartPeriod(value: unknown): value is SmartPeriod` (los dos relativos o un entero de cuatro cifras); `interface DatedPlays { byYear: PlaysByYear; thisYear: number }`; `matchesSmartList(list, tags, separators, plays?: number, dated?: DatedPlays): boolean | null`.
- Produces: `PlanInput.datedPlaysOf?(path: string): DatedPlays | undefined`; `SmartSyncDeps.now(): Date`.

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// smartList.test.ts   rule = { field: SMART_PLAYS_FIELD, op: 'gt', value: '4', period }
// 'compares the plays of its own year'   byYear { 2025: 9, 2026: 1 }, total 10
expect(match({ period: 2025 }, 2026)).toBe(true)
expect(match({ period: 2026 }, 2026)).toBe(false)
// 'moves this year and last year with the clock'
expect(match({ period: 'thisYear' }, 2025)).toBe(true)
expect(match({ period: 'thisYear' }, 2026)).toBe(false)
expect(match({ period: 'lastYear' }, 2026)).toBe(true)
expect(match({ period: 'lastYear' }, 2027)).toBe(false)
// 'counts a track that did not sound in the period as zero'   op 'eq', value '0', byYear {}
expect(match(never, 2026)).toBe(true)
// 'answers that nobody knows where the plays have no date, though the total is known'   plays 10, dated undefined
expect(match({ period: 'thisYear' })).toBeNull()
// 'reads a rule stored without a period as it always has'   plays 10, con y sin dated
expect(match({})).toBe(true)

// smartListSync.test.ts   el fake gana playsByYear: Record<string, PlaysByYear>
// 'takes this year from the clock of each pass, so a list left open over New Year moves on'
// now = 2026-12-31 23:50 → house entra; now = 2027-01-01 00:10, misma lista y misma app → sale
expect(engine.saves.at(-1)).toMatchObject({ kind: 'remove' })
// it.each(rekordbox, traktor, serato, virtualdj): 'leaves the %s playlist as it is, whose plays have no date'
// lista ya enlazada con pistas dentro, plays conocidas, sin playsByYear, regla 'thisYear'
expect(fake.saves).toHaveLength(before)
// 'gives no count for a period where the plays have no date'
expect(await sync.previewCounts(thisYear)).toEqual({ engine: 1 })

// smartListIpc.test.ts
// 'keeps the period of a plays rule'
expect(saved.rules).toEqual([{ field: '@plays', op: 'gt', value: '3', period: 'lastYear' }])
// 'saves no period on another field'   { field: 'bpm', …, period: 2026 }
expect(saved.rules[0]).not.toHaveProperty('period')
// 'refuses a period that is not one'   'sometimes', 26, 2026.5
await expect(save(rule)).rejects.toThrow()

// smartListStore.test.ts
// 'writes a period under the same version of the file and reads it back'
expect(onDisk.version).toBe(1)
expect(reopened.get(id)?.rules[0].period).toBe('thisYear')
```

- [ ] **Step 2: Verlos fallar**

Run: `lockf /tmp/surco-heavy.lock npx vitest run src/shared/smartList.test.ts src/main/smartListPlan.test.ts src/main/smartListSync.test.ts src/main/smartListIpc.test.ts src/main/smartListStore.test.ts`
Expected: FAIL en los nuevos. El del store puede pasar ya: fija que el formato no cambia.

- [ ] **Step 3: Implementar**

- `rulesOf` (`smartListIpc.ts:31-49`) copia campo a campo y hoy tiraría el periodo sin decir nada: hay que añadirlo, validado en `isRule`.
- `Held` gana `byYear: Map<string, PlaysByYear>`, relleno en `collectionOf` y vacío donde `nameTaken` monta su vista.
- Los tres sitios que llaman a `matchesSmartList` pasan los dos datos: `planSmartList`, `holdsOnlyMatches` y `previewCounts`. El año sale de `deps.now()` al empezar cada lista o cada cuenta, nunca al crear el sync.
- En `index.ts`, `now: () => new Date()`.
- Un periodo guardado que no se reconoce responde «no se sabe», así la playlist no se toca.

- [ ] **Step 4: Verlos pasar y mutar**

Run: el del Step 2 más `src/main/smartListSync.integration.test.ts`
Expected: PASS. Mutaciones: tratar «sin fecha» como 0 (caen los cuatro `leaves the … playlist as it is`) y leer el reloj al crear el sync (cae el de Año Nuevo). Restaura.

- [ ] **Step 5: Cierre y commit**

```bash
git add apps/desktop/src/shared/smartList.ts apps/desktop/src/shared/smartList.test.ts apps/desktop/src/main/smartListPlan.ts apps/desktop/src/main/smartListPlan.test.ts apps/desktop/src/main/smartListSync.ts apps/desktop/src/main/smartListSync.test.ts apps/desktop/src/main/smartListSync.integration.test.ts apps/desktop/src/main/smartListIpc.ts apps/desktop/src/main/smartListIpc.test.ts apps/desktop/src/main/smartListStore.test.ts apps/desktop/src/main/index.ts
git commit -m "Let a smart list rule ask for the plays of a period"
```

---

### Task 5: El periodo en la ventana de la lista inteligente

> **BLOQUEADA hasta que Vicent vea un boceto** del sitio del periodo (Conflicto 4). No empezarla antes. Las Tasks 1 a 4 no dependen de ella. Si el boceto cambia el sitio, solo cambian el dibujo y el Step 5.

**Files:**
- Modify: `src/renderer/src/hooks/useSmartTree.ts`, `src/renderer/src/components/SmartListModal.tsx`, los 8 `locales/*.json`
- Test: `useSmartTree.test.tsx`, `SmartListModal.test.tsx`

**Interfaces:**
- Consumes: `SmartPeriod`, `SmartRule.period` (Task 4); `usePlayYears` y `DATED_PLAYS_PROGRAM` (Task 2), la misma lectura del menú de orden; `sidebar.sort.always` (Task 3).
- Produces, en `SmartListModalProps`: `datedPlays: boolean` y `playYears: readonly number[]`.
- Testid: `smart-rule-${i}-period`. Valores: `always`, `thisYear`, `lastYear` y el año.

**Textos:**

| Clave | ca | de | en | es | fr | it | ja | pt-BR |
|---|---|---|---|---|---|---|---|---|
| `sources.smart.period` | Període | Zeitraum | Period | Periodo | Période | Periodo | 期間 | Período |
| `sources.smart.thisYear` | Aquest any | Dieses Jahr | This year | Este año | Cette année | Quest'anno | 今年 | Este ano |
| `sources.smart.lastYear` | L'any passat | Letztes Jahr | Last year | El año pasado | L’année dernière | L'anno scorso | 昨年 | Ano passado |

- [ ] **Step 1: Escribir los tests que fallan**

```ts
// useSmartTree.test.tsx
// 'offers the period only when the lists go to Engine DJ, and asks for its years as the dialog opens'
expect(modal({ syncEngine: true })?.datedPlays).toBe(true)
await waitFor(() => expect(hook.result.current.modal?.playYears).toEqual([2026, 2025]))
expect(modal({ syncEngine: false })?.datedPlays).toBe(false)
expect(api.dj.playYears).toHaveBeenCalledTimes(1)

// SmartListModal.test.tsx   datedPlays, playYears [2026, 2025]
// 'asks for the period of a plays rule and leaves always unsaid'
expect(optionsOf('smart-rule-0-period')).toEqual(['always', 'thisYear', 'lastYear', '2026', '2025'])
expect(saved({ pick: 'always' })).toEqual([{ field: SMART_PLAYS_FIELD, op: 'gt', value: '5' }])
expect(saved({ pick: 'thisYear' })[0].period).toBe('thisYear')
expect(saved({ pick: '2025' })[0].period).toBe(2025)
// 'has no period on another field, and drops the one it had when the field changes'
expect(screen.queryByTestId('smart-rule-0-period')).not.toBeInTheDocument()
expect(saved()[0]).not.toHaveProperty('period')
// 'offers no period where no synced program dates its plays'   datedPlays false
expect(screen.queryByTestId('smart-rule-0-period')).not.toBeInTheDocument()
// 'keeps showing the period of a saved rule, though Engine DJ is off or the year has no plays left'
// datedPlays false, playYears [], initial con period 2023
expect(screen.getByTestId('smart-rule-0-period')).toHaveTextContent('2023')
// 'counts again when the period changes'
expect(onPreview).toHaveBeenLastCalledWith({ match: 'all', rules: [{ …, period: 'lastYear' }] })
```

- [ ] **Step 2: Verlos fallar**

Run: `lockf /tmp/surco-heavy.lock npx vitest run src/renderer/src/hooks/useSmartTree.test.tsx src/renderer/src/components/SmartListModal.test.tsx`
Expected: FAIL en los nuevos.

- [ ] **Step 3: Implementar**

- `usePlayYears` se activa con la ventana abierta y Engine DJ entre los programas sincronizados. Comparte la caché con el menú de orden.
- `datedPlays` sale de los ajustes (`DJ_REACH_SETTINGS[DATED_PLAYS_PROGRAM].sync`), no de la respuesta: el selector está desde el primer momento y los años solo llegan al menú cerrado.
- El selector es el `Select` de la fila, en la segunda línea del Conflicto 4, alineado con el de regla y `steady`, con una línea (`divided`) antes del primer año. Un año guardado que ya no está en `playYears` se añade a las opciones en su sitio.

- [ ] **Step 4: Verlos pasar**

Run: el del Step 2 más `src/renderer/src/i18n`
Expected: PASS.

- [ ] **Step 5: Mirarlo en la app compilada**

Mismas precauciones que en la Task 3. Recortes a 3× de una regla «Reproducciones entre 1 y 100, el año pasado», en oscuro y claro, en alemán, italiano y francés: nada cortado, los valores miden lo mismo que sin periodo, y cambiar de periodo no mueve nada.

- [ ] **Step 6: Cierre y commit**

`git add` de la ruta exacta de cada fichero tocado de la lista de arriba, comprobado con `git status`, y:

```bash
git commit -m "Pick the period of a plays rule in the smart list window"
```

---

### Task 6: Inventario

**Files:**
- Modify: `docs/funcionalidades.md` (~9, ~3148, ~3164, ~5795, ~6076, ~6095)

- [ ] **Step 1: Escribirlo**

En los apartados que ya existen, con su evidencia en `fichero`, función y sin prometer más de lo hecho:

- «Orden por reproducciones» (§12): los años de Engine DJ en el menú, el `0×`, que salen los de toda la biblioteca de Engine, que en una playlist sin ninguna reproducción la opción sigue atenuada, que el año se recuerda con el orden, y que es el de la sesión en hora local.
- Columna «Reprod.» del Reproductor: con un año elegido enseña las de ese año.
- «Reproducciones» de las listas inteligentes, solo si la Task 5 está hecha: el periodo, qué pasa en los programas sin fecha, y que «Este año» se mueve en la primera sincronización tras Año Nuevo.
- Una frase de que está probado solo con historiales sintéticos, sin uno real de varios años.
- La línea de «Última revisión» gana la novedad como «sin publicar».

El producto dice «grabación», nunca «cara del vinilo». Sin entrada de changelog: se escribe al publicar.

- [ ] **Step 2: Comprobar y commit**

Run: `git diff --stat`
Expected: solo `docs/funcionalidades.md`.

```bash
git add docs/funcionalidades.md
git commit -m "List the Engine DJ plays by year in the feature inventory"
```

## Al publicar

Pedir a Andrea que compare un año con lo que Engine enseña al abrirlo en su historial. Hasta entonces, que `Historylist.startTime` sean segundos es una suposición; si no lo fuera, Task 1 deja la app como está hoy.
