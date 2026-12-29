# Reproducciones de una versión borrada (Engine DJ) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En Engine DJ, las escuchas de una pista que ya no está en la biblioteca pasan a la única pista que queda de la misma canción.

**Architecture:** `enginePlays.ts` sigue siendo el único sitio que cuenta. `readEnginePlays` recibe además la base `m.db` ya abierta, lee de ella las canciones de la biblioteca y devuelve el mismo mapa por origen con las huérfanas ya repartidas. Los dos lectores de `enginePlaylists.ts` no cambian su forma de consultar el mapa.

**Tech Stack:** TypeScript, better-sqlite3-multiple-ciphers, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-28-reproducciones-versiones-borradas-design.md`

## Global Constraints

- Solo Engine DJ. Ningún otro programa ni la interfaz cambian.
- Una pista nunca recibe escuchas que podrían ser de otra: se suma solo con exactamente una candidata en toda la biblioteca.
- Misma canción: mismo artista y mismo título, sin mayúsculas, con los espacios recogidos, y sin lo que va entre `()` o `[]` en el título. Sin artista o con título vacío tras quitarlo, no hay canción.
- Las sesiones con `isDeleted` siguen sin contar.
- Comentarios solo para explicar un porqué (CLAUDE.md del proyecto). Ninguno que repita el código.
- Tests desde `apps/desktop`, con `npx vitest run src/main/enginePlays.test.ts`. Nunca desde la raíz del repo.
- Worktree nuevo: antes del primer test, `npm ci` en la raíz del worktree y `node -e "require('electron')"` en `apps/desktop`.
- Los tests solo escriben en carpetas de `mkdtemp`. Nada del home.
- Commits con título descriptivo en inglés, sin cuerpo ni prefijo, con `git add` de rutas exactas.

## Review Focus

- Título con varios paréntesis o con corchetes («Song (Extended) [Remaster]»): casa con «Song».
- Artista con otras mayúsculas o espacios dobles («DJ  Herbie» y «Dj Herbie»): casa.
- Huérfana y candidata con la misma canción, pero la huérfana viene de otra biblioteca (otro `originDatabaseUuid`): es huérfana igual y suma.
- Dos huérfanas distintas de la misma canción (Radio y Edit borradas): las dos suman a la única que queda.
- Una pista viva con escuchas propias y huérfanas: la cifra es la suma de las dos.

---

### Task 1: Repartir las escuchas huérfanas

**Files:**
- Modify: `apps/desktop/src/main/enginePlays.ts`
- Modify: `apps/desktop/src/main/enginePlaylists.ts:362,438`
- Modify: `apps/desktop/src/main/enginePlaysFixture.ts`
- Test: `apps/desktop/src/main/enginePlays.test.ts`

**Interfaces:**
- Produces: `readEnginePlays(libraryDir: string, library: EngineDb): EnginePlays | null`. El mapa sigue indexado por `enginePlaysKey(originUuid, originTrackId)` de la pista de la biblioteca.
- Produces: `engineSongKey(artist: string | null, title: string | null): string | null`, exportada desde `enginePlays.ts`, `null` cuando no hay canción.

- [ ] **Step 1: Ampliar el fixture del historial**

En `enginePlaysFixture.ts`, `tracks` admite `title?: string` y `artist?: string`, y la tabla `Track` del esquema gana las columnas `title TEXT, artist TEXT`. Los tests existentes no cambian.

- [ ] **Step 2: Escribir los tests que fallan**

En `enginePlays.test.ts`, un `describe('the plays of a version no longer in the library')` con su propia biblioteca. Los nombres dicen el porqué, como los existentes. La biblioteca de base es:

```ts
const SONGS: EngineFixture = {
  tracks: [
    { id: 1, path: '../Music/ext.mp3', title: 'Move Your Love (Extended)', artist: 'Dj Herbie' },
    { id: 2, path: '../Music/other.mp3', title: 'Move Your Love', artist: 'Someone Else' },
  ],
  playlists: [{ id: 7, title: 'Friday', parentListId: 0, nextListId: 0 }],
  entities: [
    { id: 1, listId: 7, trackId: 1, nextEntityId: 2 },
    { id: 2, listId: 7, trackId: 2, nextEntityId: 0 },
  ],
}
const GONE = { id: 50, path: 'x/radio.mp3', originUuid: 'fixture-uuid', originTrackId: 900,
  title: 'Move Your Love', artist: 'Dj Herbie' }
const KEPT = { id: 51, path: 'x/ext.mp3', originUuid: 'fixture-uuid', originTrackId: 1,
  title: 'Move Your Love (Extended)', artist: 'Dj Herbie' }
```

Casos, cada uno leyendo la playlist 7 y la colección y esperando la misma cifra en las dos:

1. `GONE` suena 3 veces y `KEPT` 1: la pista 1 da `4`, la 2 no recibe nada (otro artista).
2. Al revés de paréntesis: la biblioteca tiene «Move Your Love» y la borrada «Move Your Love (Radio Edit)»: suma.
3. Dos candidatas: la biblioteca tiene además `{ id: 3, title: 'Move Your Love (Dub)', artist: 'Dj Herbie' }`. `GONE` suena 3 veces: las pistas 1 y 3 se quedan solo con las suyas.
4. Dos versiones vivas con escuchas propias y ninguna huérfana: cada una conserva su cifra.
5. Huérfana sin artista (`artist` ausente) y huérfana con título `'(Intro)'`: nadie recibe nada.
6. Huérfana en una sesión con `isDeleted: 1`: no cuenta.
7. Review Focus, uno por línea: «Move Your Love (Extended) [Remaster]» casa con «Move Your Love»; artista `'DJ  Herbie'` casa con `'Dj Herbie'`; huérfana con `originUuid: 'another-uuid'` suma; dos huérfanas distintas (Radio y Edit) suman las dos; propias más huérfanas se suman.
8. Borrar una pista de `m.db` cambia la cifra sin tocar `hm.db`: biblioteca con Extended y Dub, `GONE` suena 3 veces, primera lectura sin suma; se abre `m.db` con `better-sqlite3-multiple-ciphers`, `DELETE FROM Track WHERE id = 3` (y su fila de `PlaylistEntity` si la hay), se cierra; segunda lectura, la pista 1 da `3`.

Y un test directo de `engineSongKey`: `engineSongKey('Dj Herbie', 'Move Your Love (Extended)')` es igual a `engineSongKey('DJ  HERBIE', ' move your love ')`; `engineSongKey(null, 'X')`, `engineSongKey('', 'X')` y `engineSongKey('A', '(Intro)')` son `null`.

- [ ] **Step 3: Verlos fallar**

Run (desde `apps/desktop`): `npx vitest run src/main/enginePlays.test.ts`
Expected: FAIL en los casos nuevos (cifras sin sumar, `engineSongKey` no existe). Los existentes pasan.

- [ ] **Step 4: Implementar en `enginePlays.ts`**

- `engineSongKey` según la regla de Global Constraints.
- La consulta de `hm.db` devuelve, por pista del historial, origen, `title`, `artist` y escuchas (agrupar por `t.id`, no por origen, para no perder título y artista).
- `readEnginePlays(libraryDir, library)` lee de `library` `SELECT originDatabaseUuid, originTrackId, title, artist FROM Track`. Una fila del historial cuyo origen está en la biblioteca cuenta como hoy. Las demás son huérfanas: se agrupan por `engineSongKey` y se suman al origen de la pista de la biblioteca con esa clave solo si hay exactamente una.
- Un `hm.db` antiguo sin columnas `title` o `artist` en `Track` no debe costar las cifras: si la consulta nueva falla por columna inexistente, se cuenta como hoy, sin reparto. Añade su test con un `hm.db` creado sin esas columnas.
- La copia en memoria (`held`) se renueva también cuando cambia `m.db`: su sello incluye `stampOf(join(libraryDir, 'Database2', 'm.db'))`.
- El comentario de cabecera de `countPlays` gana el porqué del reparto en una frase.

En `enginePlaylists.ts`, las dos llamadas pasan `db`: `readEnginePlays(libraryDir, db)`.

- [ ] **Step 5: Verlos pasar**

Run: `npx vitest run src/main/enginePlays.test.ts`
Expected: PASS, todos, ninguno saltado.

- [ ] **Step 6: Mutación**

Cambia a mano «exactamente una» por «al menos una» y comprueba que cae el caso 3. Quita el filtro de `isDeleted` de las huérfanas y comprueba que cae el caso 6. Restaura y vuelve a pasar los tests. Di en el informe qué test cayó con cada mutación.

- [ ] **Step 7: Tipos, lint y los tests vecinos**

Run (desde `apps/desktop`):
`npx tsc -p tsconfig.node.json --noEmit && npx tsc -p tsconfig.web.json --noEmit && npx tsc -p tsconfig.scenarios.json --noEmit`
`npx biome check src/main/enginePlays.ts src/main/enginePlays.test.ts src/main/enginePlaysFixture.ts src/main/enginePlaylists.ts`
`npx vitest run src/main/enginePlays.test.ts src/main/enginePlaylists.test.ts src/main/smartListSync.test.ts`
Expected: sin errores, exit 0. Si algún fichero de test de esa lista no existe, dilo y pasa los que haya con «engine» en el nombre.

- [ ] **Step 8: Commit**

```bash
git add apps/desktop/src/main/enginePlays.ts apps/desktop/src/main/enginePlays.test.ts apps/desktop/src/main/enginePlaysFixture.ts apps/desktop/src/main/enginePlaylists.ts
git commit -m "Give the plays of a version removed from Engine DJ to the one that stays"
```
