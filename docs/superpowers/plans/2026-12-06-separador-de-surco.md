# Separador de Surco Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que la playlist creada desde Matching lleve un separador real entre bloques en los cinco programas DJ (rekordbox, Traktor, Engine, Serato, VirtualDJ), como los combos de Vicent, y que llegue así al USB, usando un MP3 en blanco de 1 s que trae Surco cuando el programa no tiene separador propio.

**Architecture:** main genera una vez el MP3 separador de Surco con ffmpeg-static. `PlaylistTrackRef` gana `separator?: true`. El renderer manda los bloques de Matching con una ref separador entre ellos. Cada escritor resuelve esa ref a su separador: el propio del DJ si existe (rekordbox `separatorContent`, Traktor `traktorSeparatorKey`) y si no el de Surco, que añade a su colección. Engine, Serato y VirtualDJ aprenden a reconocer el separador al leer.

**Tech Stack:** Electron main (ffmpeg-static, better-sqlite3), React 19, Vitest.

**Spec:** decisiones del 06/12 en la conversación, recogidas en la sección siguiente (no hay documento de diseño aparte).

## Decisiones (hacen de spec)

1. «Create playlist» en Matching mete un separador entre cada bloque. Los cinco programas.
2. Si la colección ya tiene separador propio, se usa ese (los combos de Vicent ya lo usan, 345 enlaces). Si no, el de Surco.
3. El separador de Surco es parte de Surco: lo genera Surco, no lo pone el usuario.
4. Si el separador no se puede usar (ffmpeg falla, el programa lo rechaza), la playlist se crea igual, sin separadores, y nada falla en silencio: `log.warn` con el motivo.

## Global Constraints

- Archivo: `Surco separator.mp3`, en `join(app.getPath('userData'), 'separator')`. MP3 CBR 320 kbps, 44 100 Hz, estéreo, 1,0 s de silencio, sin etiqueta de título (los dos reconocedores existentes exigen título vacío y duración ≤ 2 s: `IS_SEPARATOR` en `main/rekordboxPlaylists.ts:32`, `isSeparator` en `main/traktorPlaylists.ts:214`).
- Una ref separador es `{ separator: true, paths: [] }`. Nunca se resuelve como pista y nunca entra en los recuentos (`added`, `already`, `notInCollection`).
- Tras quitar duplicados y pistas que no están en la colección, no puede quedar un separador al principio, al final ni dos seguidos.
- Ningún test borra ni mueve rutas de `homedir()`, `$HOME` ni `~/Library`. Todo en `mkdtemp`. No tocar `~/Library/Pioneer`.
- Tareas pesadas (suite entera, tsc, builds, app de prueba) con `lockf /tmp/surco-heavy.lock`.
- Vitest desde `apps/desktop`: `node ../../node_modules/vitest/vitest.mjs run <fichero>`.
- Comentarios solo de por qué. Commits con título descriptivo, sin cuerpo, `git add` de rutas exactas.

## Review Focus

- Una pista que está en dos bloques: va una vez y el bloque que se queda vacío no deja dos separadores seguidos (test en Task 1).
- Colección de rekordbox con separador propio: se usa el del DJ y no se importa el de Surco (test en Task 3).
- Crear dos veces desde Matching: el separador de Surco se importa una sola vez a la colección (tests en Tasks 3, 4, 5).
- Selección de un solo bloque: ningún separador (test en Task 2).
- La exportación USB de rekordbox y de Engine copia el separador una vez y no lo cuenta como pista (test en Task 7).

---

### Task 1: Separador de Surco y refs separador

**Files:**
- Create: `apps/desktop/src/main/surcoSeparator.ts`, `apps/desktop/src/main/surcoSeparator.test.ts`
- Create: `apps/desktop/src/shared/separatorRefs.ts`, `apps/desktop/src/shared/separatorRefs.test.ts`
- Modify: `apps/desktop/src/shared/types.ts:1312` (`PlaylistTrackRef`)

**Interfaces:**
- Produces: `ensureSurcoSeparator(dir: string, ffmpeg?: string): Promise<string>` devuelve la ruta. Si ya existe no la reescribe. `surcoSeparatorDir(): string`.
- Produces: `PlaylistTrackRef.separator?: true`.
- Produces: `blockRefs(blocks: PlaylistTrackRef[][]): PlaylistTrackRef[]` mete una ref separador entre bloques no vacíos.
- Produces: `settleSeparators<T>(items: T[], isSeparator: (t: T) => boolean): T[]` quita los separadores del principio y del final y deja uno solo donde haya varios seguidos.

- [ ] **Step 1: tests que fallan.** `surcoSeparator.test.ts`, en un `mkdtemp`: el archivo existe, ffprobe da duración entre 0,9 y 1,1 s y no tiene título; una segunda llamada no cambia el `mtimeMs`. `separatorRefs.test.ts`: `blockRefs([[a,b],[],[c]])` da `[a,b,SEP,c]`; `settleSeparators([S,a,S,S,b,S])` da `[a,S,b]`.
- [ ] **Step 2:** ejecutarlos y verlos fallar.
- [ ] **Step 3:** implementar. ffmpeg: `-f lavfi -i anullsrc=r=44100:cl=stereo -t 1 -c:a libmp3lame -b:a 320k -map_metadata -1`, escribir en `.part` y renombrar.
- [ ] **Step 4:** verlos pasar. Romper la duración a 3 s y comprobar que el test falla (mutación).
- [ ] **Step 5:** commit «Generate Surco's own one-second blank separator and separator refs between blocks».

### Task 2: Matching manda los bloques con separador

**Files:**
- Modify: `apps/desktop/src/renderer/src/App.tsx` (el `onCreate` de `MatchingCreate`)
- Modify: `apps/desktop/src/renderer/src/lib/playlistView.ts` (`blocksOf` → añadir `blockGroupsOf` que devuelva `T[][]` con la misma regla de selección)
- Test: `apps/desktop/src/renderer/src/App.test.tsx` (describe de Matching), `lib/playlistView.test.ts`

**Interfaces:**
- Consumes: `blockRefs` (Task 1).
- Produces: `blockGroupsOf<T extends { id: string }>(tracks, separatorBefore, chosen): T[][]`. Una pista repetida solo se queda en su primer bloque.

- [ ] **Step 1:** **avisar a Vicent antes del commit.** El test «puts it in the new playlist once» pasa a esperar `[r1, r2, {separator:true}, r3, r4]`. Lo que deja de hacer la app es crear la playlist sin separadores. Test nuevo: con una pista elegida de un solo bloque, ninguna ref separador.
- [ ] **Step 2:** verlos fallar. **Step 3:** implementar. **Step 4:** verlos pasar. **Step 5:** commit «Send Matching's blocks with a separator between them when creating a playlist».

### Task 3: rekordbox

**Files:**
- Modify: `apps/desktop/src/main/rekordboxPlaylistWrite.ts` (plan de `create` en `:231` y escritura en `:435`), `apps/desktop/src/main/rekordboxPlaylistEdit.ts` (`addToPlaylist` acepta el id del separador repetido), `apps/desktop/src/main/rekordboxReads.ts:81` (`hasSeparator`)
- Test: `rekordboxPlaylistWrite.test.ts`, `rekordboxPlaylistEdit.test.ts` (copias de `master.db` en temporal, nunca la real)

**Interfaces:**
- Consumes: `ensureSurcoSeparator`, `settleSeparators`.
- Produces: `separatorFor(db, surcoPath: string | null): string | null` con el `separatorContent(db)` del DJ, o la fila del archivo de Surco si ya está, o `null`.

- [ ] **Step 1: tests que fallan.**
  1. Colección con separador propio: la playlist nueva tiene `[a, sepDJ, b]` y el contenido de Surco no se importa.
  2. Colección sin separador: el de Surco se añade una vez a `djmdContent` (por la misma vía que la operación `track` con `facts`, `planTrack` en `:239`) y la playlist tiene `[a, sepSurco, b]`.
  3. Crear dos veces solo deja una fila del archivo de Surco.
  4. `hasSeparator` es true sin separador propio cuando el de Surco existe, y así «Insertar separador encima» funciona para todos.
- [ ] **Steps 2-4:** fallar, implementar, pasar. Mutación: forzar `separatorFor` a null y ver fallar 1-2.
- [ ] **Step 5:** commit «Put the DJ's separator, or Surco's, between Matching blocks in a new rekordbox playlist».

### Task 4: Traktor

**Files:** `apps/desktop/src/main/traktorPlaylistEdit.ts` (`create` en `:150`, `src.separator` en `:386`; añadir a la colección como `applyTrack` en `:248`), tests en `traktorPlaylistEdit.test.ts`.

- [ ] Los mismos cuatro tests que en Task 3 sobre un NML de fixture. TDD, mutación y commit «Put the DJ's separator, or Surco's, between Matching blocks in a new Traktor playlist».

### Task 5: Engine DJ

**Files:** `apps/desktop/src/main/engineEdits.ts` (`create`, resolución en `:52`), `apps/desktop/src/main/enginePlaylists.ts:286-302` (lectura), tests en `engineEdits.test.ts` y `enginePlaylists.test.ts`.

- [ ] **Step 0: medir** en una copia de una base de Engine de fixture si `PlaylistEntity` admite la misma pista dos veces en una lista. Si no la admite, parar y avisar a Vicent: haría falta un separador por bloque.
- [ ] Tests: crear con separador añade el archivo de Surco a la colección una vez (`insertEngineTrack`, `engineLibrary.ts:451`) y lo pone entre bloques. Al leer, una pista de ≤ 2 s sin título sale con `separator: true`. TDD y commit.

### Task 6: Serato y VirtualDJ

**Files:** `apps/desktop/src/main/seratoCrateEdits.ts:202`, `apps/desktop/src/main/virtualdjListsWrite.ts:233,424`, y sus lectores (`virtualdjLibrary.ts:213` y el lector de crates de Serato). Tests junto a cada uno.

- [ ] **Step 0: medir** si un crate de Serato y una lista de VirtualDJ admiten la misma ruta dos veces. Si no, parar y avisar.
- [ ] Tests: crear con separador escribe la ruta del archivo de Surco entre bloques. Al leer, esa ruta (o un archivo de ≤ 2 s sin título, si el lector tiene duración) sale con `separator: true`. TDD y un commit por programa.

### Task 7: USB y comprobación final

- [ ] Test de escenario: una playlist de rekordbox y otra de Engine creadas desde Matching con dos bloques. La exportación USB copia el separador una vez, `exportCounts` no lo cuenta y la playlist del USB conserva el orden `[a, sep, b]`. Si `engineUsbExport.ts:384` lo pierde (hoy pone `separator: false`), arreglarlo en esta tarea.
- [ ] Puerta: lint, los tres tsc y la suite entera con `lockf`. Después la skill /code-review. Probar en la app con el ratón real con una copia de la base, nunca la colección real de rekordbox.
