# Smart lists de Engine DJ

Un usuario preguntó por qué no ve las smart lists de Engine DJ en Surco. Surco solo lee la tabla `Playlist` de `m.db`. Las smart lists van en otra tabla, `Smartlist`, y nadie la lee. Objetivo: verlas y abrirlas como las smart playlists de rekordbox (`rekordboxSmartList.ts`, `rekordboxPlaylists.ts:95`), solo lectura.

## Formato medido (Engine DJ 5.3, 15/12)

Medido creando listas en Engine real. Las filas de abajo son las que escribió Engine, literales: úsalas como datos de los tests.

```
Smartlist(listUuid TEXT PK, title, parentPlaylistPath, nextPlaylistPath, nextListUuid, rules, lastEditTime)
```

- `parentPlaylistPath`: `''` en la raíz. Si no, los títulos desde la raíz hasta la carpeta, unidos con `;` y con `;` al final (`'Bases;'`, `'Bases;Sub;'`). Hay que calcularlo en Surco desde `Playlist`: la vista `PlaylistPath` de sqlite3 lo devuelve al revés.
- Orden entre hermanas: cadena por `nextListUuid` (`''` = la última). Engine las pone detrás de las playlists del mismo padre.
- `rules`: `{"match":"all"|"one","rules":[{"col","con","param","v"}],"rv":2}`. `match` `all` une con AND, `one` con OR.

Reglas reales:

```
{"match":"all","rules":[{"col":"album","con":"LIKE","param":"'%Extended%'","v":"2.20.0"}],"rv":2}
{"match":"one","rules":[{"col":"ROUND(bpmAnalyzed)","con":"BETWEEN","param":"120 AND 128","v":"2.20.0"},{"col":"album","con":"NOT LIKE","param":"'%Remix%'","v":"2.20.0"}],"rv":2}
{"match":"all","rules":[{"col":"album","con":"BEGINSWITH","param":"'A%'","v":"2.20.0"},{"col":"artist","con":"ENDSWITH","param":"'%B'","v":"2.20.0"},{"col":"comment","con":"=","param":"'Promo'","v":"2.20.0"},{"col":"genre","con":"!=","param":"'Techno'","v":"2.20.0"},{"col":"label","con":"IS NOT","param":"'false'","v":"2.20.0"}],"rv":2}
{"match":"all","rules":[{"col":"dateAdded","con":">","param":"1797375599","v":"2.20.0"},{"col":"dateAdded","con":"<","param":"1797289200","v":"2.20.0"},{"col":"fileType","con":"LIKE","param":"'mp3'","v":"2.20.0"},{"col":"isAnalyzed","con":"=","param":"true","v":"2.20.0"},{"col":"key","con":"=","param":"11","v":"2.20.0"},{"col":"key","con":"IN","param":"(12,13,10,14)","v":"2.20.0"}],"rv":2}
{"match":"all","rules":[{"col":"IFNULL(rating, 0)","con":">","param":"60","v":"2.20.0"},{"col":"stemsStatus","con":"=","param":"false","v":"2.20.0"},{"col":"year","con":"<","param":"2020","v":"2.20.0"},{"col":"length","con":"=","param":"330","v":"2.20.0"},{"col":"title","con":"LIKE","param":"'%Mix%'","v":"2.20.0"},{"col":"label","con":"IS","param":"'true'","v":"2.20.0"}],"rv":2}
{"match":"all","rules":[{"col":"dateAdded","con":"BETWEEN","param":"1797289200 AND 1797375599","v":"2.20.0"}],"rv":2}
```

Qué significa cada pieza:

| col | con | param |
|---|---|---|
| album, artist, comment, genre, label, title | `LIKE` `NOT LIKE` `BEGINSWITH` `ENDSWITH` (patrón con `%` ya puesto), `=` `!=` | texto entre comillas simples |
| las mismas | `IS` = vacío, `IS NOT` = no vacío | `'true'`/`'false'`, que no cuenta (medido: label `IS 'true'` da las 7 pistas sin sello, `IS NOT 'false'` las 16 con sello) |
| fileType | `LIKE` | `'mp3'` |
| `ROUND(bpmAnalyzed)`, year, length (segundos), `IFNULL(rating, 0)` (0-100, 3 estrellas = 60), dateAdded (Unix) | `>` `<` `=` `BETWEEN` | número, o `a AND b` |
| key | `=` / `IN` (compatible, lista ya calculada por Engine) | número / `(a,b,c)` |
| isAnalyzed (regla «Grid exists») | `=` | `true`/`false` |
| stemsStatus (regla «Stems exists») | `=` | `true`/`false`. **No es columna**: Engine la calcula con su función `GET_STEMS_STATUS` sobre sus ficheros `.stems` |

## Decisiones (Vicent)

- Una lista con regla `stemsStatus` sale en el árbol, pero al abrirla queda vacía con un aviso corto: Surco no sabe calcular los stems. Nunca enseña pistas que Engine no pondría.
- Una lista con cualquier otra cosa desconocida (col, con o param que no se entienda, JSON roto) se oculta, como hace rekordbox (`smartListContent(...) === null`).
- Solo lectura: sin renombrar, borrar, arrastrar, soltar ni pegar. Copiar tracklist sí, como en las demás listas.

## Reglas de seguridad

- Nunca se mete en el SQL de Surco un trozo de `col`, `con` o `param` tal cual. Cada `col` y cada `con` pasan por una lista blanca que da la expresión de Surco. Cada `param` se parsea (texto entre comillas con `''` como comilla escapada, entero, `a AND b`, `(a,b,...)`, `true`/`false`) y va como parámetro `?`.
- Los `LIKE` llevan `ESCAPE '\'`, como Engine (lo dicen las cadenas de su binario).

## Tareas

Un subagente cada vez. Cada tarea va con TDD, commit propio con título descriptivo, sin cuerpo ni trailers, y `git add` de rutas exactas.

### Task 1: `main/engineSmartList.ts`: reglas a SQL

- `engineSmartListContent(rules: string): { where: string; params: (string | number)[] } | 'stems' | null` sobre `Track t`. Es el equivalente de `smartListContent` en rekordbox.
- Tests con las seis reglas reales de arriba, más rotos: JSON inválido, `col` desconocida, `con` desconocido, param sin comillas en un texto. Cada test dice por qué importa (p. ej. «una regla que Surco no entiende no puede mostrar pistas que Engine no pondría»).
- Prueba contra datos: una base en memoria con el esquema de `engine3Fixture.ts` y unas pocas pistas que separen cada regla (sello nulo frente a sello puesto, BPM 119/120/128/129, etc.).

### Task 2: Árbol, lectura de la lista y USB

- `readEngineTree` (`enginePlaylists.ts:107`) añade las smart lists. El id es `engine-smart:<listUuid>`; comprobar que no choca con ningún id especial de `shared/`. Nodo `{ kind: 'playlist', smart: true }`, sin `count`, como rekordbox. Si la lista usa stems, además `unsupported: true`, campo nuevo y opcional de `SourceNode`. Va detrás de las playlists de su padre, en el orden de la cadena. Si el padre no existe o no está persistido, no sale.
- `readEnginePlaylist` (`enginePlaylists.ts:299`) con un id `engine-smart:` lee las pistas que cumplen las reglas, por `dateAdded DESC, id DESC` como Todas las pistas, con las mismas filas y portadas que una playlist. Stems da `[]`.
- `readEngineUsbSelection` (`engineUsbSource.ts`) pone una smart list en el USB con las pistas que cumple, como hizo rekordbox (commit 7502ff2c9). Stems da una lista vacía.
- Ninguna escritura de Engine (`enginePlaylistEditIpc.ts`, `engineEdits.ts`, cola) acepta un id `engine-smart:`: test de que se rechaza.
- `enginePlaylistsFixture.ts` gana smart lists con las reglas reales, una de ellas en una carpeta.

### Task 3: Renderer y textos

- `SourceTree.tsx:473`: hoy `menuEdit` da el `edit` completo a cualquier nodo `smart`. Eso sirve para renombrar y borrar en rekordbox, pero no aquí. Una smart list de Engine no ofrece renombrar ni borrar. Buscar cómo distingue el árbol la fuente (Engine frente a rekordbox) antes de añadir nada.
- Nodo `unsupported`: al abrirlo, la lista vacía muestra un aviso de una línea en todos los idiomas (tuteo), sin guion largo ni dos puntos. Algo como «Esta lista usa Stems y solo Engine sabe calcularla». Ver cómo muestran hoy su estado vacío las demás listas y reutilizarlo.
- `docs/funcionalidades.md`: sección junto a la de rekordbox (línea ~1701).

### Task 4: Comprobación contra Engine real

- Con la copia de `m.db` (`/private/tmp/claude-501/s/869190096687/scratchpad/engine-oracle`, **solo lectura**), los recuentos de Surco deben coincidir con los que mostró Engine: Smartlist 7, Smartlist 2 22, Smartlist 3 0, Smartlist (en Bases) 1, Smartlist 6 7, Smartlist 7 16, Smartlist 8 0. Smartlist 5 lleva stems, así que queda vacía con el aviso.
- App compilada con un perfil propio que apunte a esa copia (ver la memoria «perfil temporal abre rekordbox real»), sin activar la ventana, y recorte 3× de la smart list abierta y de la de stems.

## Normas del proyecto que aplican

- Suites, builds y apps de prueba con `lockf /tmp/surco-heavy.lock`. Nada de borrar ni mover rutas fuera de temporales. No tocar `~/Music/Engine Library`, ni la real ni la de nadie.
- `vitest` desde `apps/desktop`, sin filtrar por ruta desde la raíz. Los tres `tsc` (`tsconfig.web`, `.node` y `.scenarios`) y Biome sin avisos.
- Comentarios solo para explicar por qué (las reglas de Engine lo merecen).
